import com.google.gson.Gson;
import java.io.*;
import java.nio.file.*;
import java.util.*;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.*;
import net.minecraft.core.registries.*;
import net.minecraft.server.level.*;
import net.minecraft.world.entity.item.*;
import net.minecraft.world.level.*;
import net.minecraft.world.level.block.*;
import net.minecraft.world.level.block.state.BlockState;
import static net.minecraft.world.level.block.state.properties.BlockStateProperties.POWERED;
import net.minecraft.world.phys.AABB;

// Test plan emitted from the same .litematic bytes decoded by Lens.
// In the Lab harness beforeTick and step surround one unpaced server tick.
class Experiment implements AutoCloseable {
  record Cell(int[] pos,String spec) {}
  record Plan(Cell[] cells,int[][] triggers,int[] pulses,int[] max,int end) {}
  final ServerLevel w;
  final Plan plan;
  final PrintWriter trace,perf;
  final Map<BlockPos,BlockState> initial=new LinkedHashMap<>(), previous=new HashMap<>();
  final List<BlockPos> volume=new ArrayList<>(), switches=new ArrayList<>();
  final Set<Integer> pulses=new HashSet<>();
  final AABB bounds;
  int age=-1,warm,delay,round;
  long start;
  BlockPos pos(int[] p) { return new BlockPos(p[0],128+p[1],p[2]); }

  Experiment(ServerLevel world,String[] args) throws IOException {
    w=world;
    plan=new Gson().fromJson(Files.readString(Path.of("plan.json")),Plan.class);
    w.setChunkForced(0,0,true);
    w.getChunk(0,0);
    trace=new PrintWriter("concrete.tsv");
    perf=new PrintWriter("perf.tsv");
    var registry=w.registryAccess().lookupOrThrow(Registries.BLOCK);
    try { for(var c:plan.cells) {
      var state=BlockStateParser.parseForBlock(registry,c.spec,false).blockState();
      if(initial.put(pos(c.pos),state)!=null) throw new IllegalStateException("duplicate cell");
    }} catch (com.mojang.brigadier.exceptions.CommandSyntaxException e) {throw new IOException(e);}
    for(var p:plan.triggers) switches.add(pos(p));
    for(int t:plan.pulses) pulses.add(t);
    var size=plan.max;
    for(int y=0;y<=size[1];y++) for(int z=0;z<=size[2];z++) for(int x=0;x<=size[0];x++)
      volume.add(new BlockPos(x,128+y,z));
    bounds=new AABB(0,128,0,size[0]+1,129+size[1],size[2]+1);
  }

  void install() {
    for(var p:volume)
      w.setBlock(p,initial.getOrDefault(p,Blocks.AIR.defaultBlockState()),Block.UPDATE_KNOWN_SHAPE);
  }

  void sample() {
    trace.print(age);
    for(var p:volume) {
      var state=w.getBlockState(p);
      var last=previous.getOrDefault(p,Blocks.AIR.defaultBlockState());
      if(state==last) continue;
      previous.put(p,state);
      trace.print("\t"+p.getX()+","+(p.getY()-128)+","+p.getZ()+" "+state);
    }
    for(var b:w.getEntitiesOfClass(FallingBlockEntity.class,bounds)) {
      var v=b.getDeltaMovement();
      trace.print("\t@ "+b.getBlockState()+" "+b.getX()+" "+(b.getY()-128)+" "+b.getZ()+" "+v.x+" "+v.y+" "+v.z);
    }
    trace.println();
    if(!w.getEntitiesOfClass(ItemEntity.class,bounds).isEmpty())
      throw new IllegalStateException("unexpected item drop at "+age);
  }

  void beforeTick() {
    if (age<0) {
      if(++warm>10000) throw new IllegalStateException("chunk load timeout");
      if(warm<30||!w.areEntitiesActuallyLoadedAndTicking(new ChunkPos(0,0))) return;
      if(delay++==0) install();
      if(delay<26) return;
      age=0;
      if(round==0) sample();
      start=System.nanoTime();
    }
    if(pulses.contains(age)) for(var p:switches)
      w.setBlockAndUpdate(p,w.getBlockState(p).cycle(POWERED));
  }

  boolean step() {
    if(age<0) return false;
    age++;
    if(round==0) sample();
    if(age<plan.end) return false;
    long dt=System.nanoTime()-start;
    if(round>0) perf.println(round+" "+dt);
    for(int z:new int[]{2,7,12}) for(int x=4;x<=13;x++) {
      var src=initial.get(new BlockPos(2,128+9+(13-x),z));
      var target=w.getBlockState(new BlockPos(x,129,z));
      if(!target.toString().equals(src.toString().replace("_powder","")))
        throw new IllegalStateException("incorrect output at "+x+","+z+" "+target+" "+src);
    }
    if(++round>16) return true;
    age=-1;
    delay=0;
    return false;
  }

  boolean clockDuringTrial() {return false;}
  public void close(){trace.close();perf.close();}
}
