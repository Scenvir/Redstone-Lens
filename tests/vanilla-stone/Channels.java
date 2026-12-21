import java.io.*;
import java.nio.file.*;
import java.util.*;
import com.google.gson.Gson;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.*;
import net.minecraft.core.registries.*;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.world.level.ChunkPos;
import net.minecraft.world.level.block.*;
import net.minecraft.world.level.block.state.BlockState;

class Experiment implements AutoCloseable {
  record Cell(int[] pos, String spec) {}
  record Case(Cell[] cells) {}
  record Plan(Case[] channels, int steps) {}
  final Plan plan;
  final ServerLevel w;
  final PrintWriter trace;
  final Map<BlockPos, BlockState> previous = new HashMap<>();
  int age = -1, warm;

  Experiment(ServerLevel world, String[] args) throws IOException {
    w = world;
    plan = new Gson().fromJson(Files.readString(Path.of("plan.json")), Plan.class);
    trace = new PrintWriter("channels.tsv");
    w.setChunkForced(0,0,true);
    w.getChunk(0,0);
  }
  BlockPos p(int k,int x,int y,int z) {return new BlockPos(4+x,128+5*k+y,8+z);}
  void beforeTick(){
    if(age>=0) return;
    if(++warm>20000) throw new IllegalStateException("chunks");
    if(warm<30||!w.areEntitiesActuallyLoadedAndTicking(new ChunkPos(0,0)))return;
    age=0;
    try {
      var registry = w.registryAccess().lookupOrThrow(Registries.BLOCK);
      for(int k=0;k<plan.channels.length;k++)for(var cell:plan.channels[k].cells){
        var a=cell.pos;
        w.setBlock(p(k,a[0],a[1],a[2]), BlockStateParser.parseForBlock(registry,cell.spec,false).blockState(), Block.UPDATE_KNOWN_SHAPE);
      }
    } catch(Exception e){throw new RuntimeException(e);}
    sample();
  }
  void sample(){
    for(int k=0;k<plan.channels.length;k++) for(int x=0;x<=6;x++) for(int y=0;y<=1;y++) {
      var at=p(k,x,y,0);
      var st=w.getBlockState(at);
      var prev=previous.put(at,st);
      if(prev==st || (prev==null&&st.isAir())) continue;
      String id = BuiltInRegistries.BLOCK.getKey(st.getBlock()).getPath();
      String level = st.is(Blocks.LAVA)||st.is(Blocks.WATER)?" "+st.getValue(LiquidBlock.LEVEL):"";
      trace.println(age+" "+k+" "+x+" "+y+" "+id+level);
    }
  }
  boolean step(){
    if(age<0)return false;
    age++;
    sample();
    return age>=plan.steps;
  }
  boolean clockDuringTrial(){return false;}
  public void close(){trace.close();}
}
