import com.google.gson.Gson;
import java.io.*;
import java.nio.file.*;
import java.util.*;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.Registries;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.entity.item.*;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.block.*;
import net.minecraft.world.level.block.state.properties.BlockStateProperties;
import net.minecraft.world.phys.AABB;

// Compare the original flowing channel to the two-source demo in one world.
class Experiment implements AutoCloseable {
  record Cell(int[] pos, String spec) {}
  final ServerLevel w;
  final PrintWriter trace;
  final Random[] launch = {new Random(0), new Random(0)};
  final List<BlockPos> before = new ArrayList<>();
  int age = -1, warm;

  Experiment(ServerLevel w, String[] args) throws IOException {
    this.w = w;
    trace = new PrintWriter("sand.tsv");
    for (int x=0;x<2;x++) {
      w.setChunkForced(x,0,true);
      w.getChunk(x,0);
    }
  }
  int height(int k) {return 128+64*k;}
  AABB bounds(int k) {return new AABB(0,height(k)-1,0,21,height(k)+10,10);}
  void install() throws Exception {
    var registry = w.registryAccess().lookupOrThrow(Registries.BLOCK);
    var cells = new Gson().fromJson(Files.readString(Path.of("plan.json")),Cell[].class);
    for (int k=0;k<2;k++) for (var cell:cells) {
      var p = cell.pos;
      if (k==0 && p[0]==4 && p[1]==1 && p[2]==4) continue;
      var at = new BlockPos(p[0],height(k)+p[1],p[2]);
      var state = BlockStateParser.parseForBlock(registry,cell.spec,false).blockState();
      w.setBlock(at,state,Block.UPDATE_SKIP_ALL_SIDEEFFECTS);
      if (state.is(Blocks.WATER)) w.scheduleTick(at,state.getFluidState().getType(),5);
    }
    // Both charges consume their launch angles before the underwater blast.
    // Restore the shared random sequence just before each explosion.
    var field=ServerLevel.class.getDeclaredField("entityManager");
    field.setAccessible(true);
    var manager=field.get(w);
    var hook=manager.getClass().getDeclaredField("callbacks");
    hook.setAccessible(true);
    var original=hook.get(manager);
    hook.set(manager,java.lang.reflect.Proxy.newProxyInstance(getClass().getClassLoader(),
        new Class<?>[]{hook.getType()},(proxy,m,args)->{
      var result=m.invoke(original,args);
      if(m.getName().equals("onDestroyed") && args[0] instanceof PrimedTnt t && t.getFuse()==0) {
        var r=w.getRandom();
        r.setSeed(0);
        r.nextDouble();
        r.nextDouble();
        if(age==107) for(int i=0;i<1352;i++) r.nextFloat();
      }
      return result;
    }));
  }
  void beforeTick() {
    if (age<0) {
      if (++warm>10000) throw new IllegalStateException("chunks");
      if (warm<30) return;
      for (int x=0;x<2;x++) {
        var c=new ChunkPos(x,0);
        if (!w.areEntitiesActuallyLoadedAndTicking(c)) return;
      }
      try { install(); } catch (Exception e) { throw new RuntimeException(e); }
      age=0;
    }
    for (int k=0;k<2;k++) {
      int h=height(k);
      if (age==107) {
        for (int x=0;x<=20;x++) for (int y=0;y<9;y++) for (int z=0;z<9;z++) {
          var p=new BlockPos(x,h+y,z);
          if (!w.getBlockState(p).isAir()) before.add(p);
        }
      }
      if (age!=0 && age!=28 && age!=64) continue;
      var pos=age==0 ? new BlockPos(3,h+1,2) :
          age==28 ? new BlockPos(5,h+2,3) : new BlockPos(2,h+6,5);
      ((LeverBlock)w.getBlockState(pos).getBlock()).pull(w.getBlockState(pos),w,pos,null);
      for (var t:w.getEntitiesOfClass(PrimedTnt.class,bounds(k))) if (t.getFuse()==80) {
        double a=launch[k].nextDouble()*(float)(Math.PI*2);
        t.setDeltaMovement(-0.02*Math.sin(a),0.2f,-0.02*Math.cos(a));
      }
    }
  }
  void body(int k,int fuse,Entity b) {
    var v=b.getDeltaMovement();
    trace.print("\t"+fuse+" "+b.getX()+" "+(b.getY()-height(k))+" "+b.getZ()+" "+v.x+" "+v.y+" "+v.z);
  }
  boolean step() {
    if (age<0) return false;
    age++;
    for (int k=0;k<2;k++) {
      int h=height(k);
      var water=w.getBlockState(new BlockPos(3,h+1,4));
      int level=water.is(Blocks.WATER) ? water.getValue(BlockStateProperties.LEVEL) : -1;
      int landed=w.getBlockState(new BlockPos(6,h+1,7)).is(Blocks.SAND) ? 1 : 0;
      long broken=before.stream().filter(p->p.getY()>=h && p.getY()<h+9 && w.getBlockState(p).isAir()).count();
      trace.print(k+" "+age+" "+level+" "+landed+" "+broken);
      for (var b:w.getEntitiesOfClass(PrimedTnt.class,bounds(k))) body(k,b.getFuse(),b);
      for (var b:w.getEntitiesOfClass(FallingBlockEntity.class,bounds(k))) body(k,-1,b);
      trace.println();
    }
    return age==108;
  }
  boolean clockDuringTrial(){return false;}
  public void close(){trace.close();}
}
